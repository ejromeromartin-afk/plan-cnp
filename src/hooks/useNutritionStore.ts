import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  clearFirestoreSyncError,
  db,
  isFirestoreQuotaPaused,
  OperationType,
  raceWithFirestoreQuotaPause,
  reportFirestoreError,
} from '../lib/firebase';
import { WEEKLY_MENU } from '../data/nutritionData';
import type {
  CustomFoodItem,
  CustomInventoryItem,
  ExtraMealEntry,
  MealKey,
  MealOptionEdit,
  NutritionDayId,
  NutritionDayPlan,
  NutritionStateData,
  SavedMealTemplate,
  ScanHistoryEntry,
} from '../types/nutrition';
import {
  getDateMealEditKey,
  getMealEditKey,
  restoreMealOptionInMenu,
  sanitizeCustomFood,
  sanitizeCustomFoodsList,
  sanitizeMealEditsMap,
  sanitizeMealOptionEdit,
  sanitizeSavedMeal,
  sanitizeSavedMealsList,
} from '../utils/mealEditor';
import { sanitizeNutritionStateForFirestore } from '../utils/nutritionMath';

const LOCAL_STORAGE_KEY = 'plan_cnp_nutrition_v1';
const LOCAL_DIRTY_KEY = 'plan_cnp_nutrition_dirty_v1';
const CUSTOM_MENU_STORAGE_KEY = 'plan_cnp_custom_weekly_menu_v1';

function loadNutritionDirty(): boolean {
  try {
    return window.localStorage.getItem(LOCAL_DIRTY_KEY) === '1';
  } catch {
    return false;
  }
}

function saveNutritionDirty(dirty: boolean): void {
  try {
    window.localStorage.setItem(LOCAL_DIRTY_KEY, dirty ? '1' : '0');
  } catch {
    // Ignore
  }
}

function loadSavedCustomMenu(): NutritionDayPlan[] | null {
  try {
    const raw = window.localStorage.getItem(CUSTOM_MENU_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== 7) return null;
    const valid = parsed.every(
      (d) => d && typeof d === 'object' && Array.isArray((d as NutritionDayPlan).meals)
    );
    return valid ? (parsed as NutritionDayPlan[]) : null;
  } catch {
    return null;
  }
}

const DEFAULT_NUTRITION_STATE: NutritionStateData = {
  completedMeals: {},
  mealVariants: {},
  mealEdits: {},
  customFoods: [],
  savedMeals: [],
  extraMeals: {},
  supplements: {},
  inventoryChecked: {},
  customInventory: [],
  scanHistory: [],
};

function loadLocalNutrition(): NutritionStateData {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return DEFAULT_NUTRITION_STATE;
    const parsed = JSON.parse(raw) as Partial<NutritionStateData>;
    return {
      completedMeals: parsed.completedMeals && typeof parsed.completedMeals === 'object' ? parsed.completedMeals : {},
      mealVariants: parsed.mealVariants && typeof parsed.mealVariants === 'object' ? parsed.mealVariants : {},
      mealEdits: sanitizeMealEditsMap(parsed.mealEdits),
      customFoods: sanitizeCustomFoodsList(parsed.customFoods),
      savedMeals: sanitizeSavedMealsList(parsed.savedMeals),
      extraMeals: parsed.extraMeals && typeof parsed.extraMeals === 'object' ? parsed.extraMeals : {},
      supplements: parsed.supplements && typeof parsed.supplements === 'object' ? parsed.supplements : {},
      inventoryChecked: parsed.inventoryChecked && typeof parsed.inventoryChecked === 'object' ? parsed.inventoryChecked : {},
      customInventory: Array.isArray(parsed.customInventory) ? parsed.customInventory : [],
      scanHistory: Array.isArray(parsed.scanHistory) ? parsed.scanHistory : [],
    };
  } catch {
    return DEFAULT_NUTRITION_STATE;
  }
}

export function useNutritionStore(user: User | null, authReady: boolean) {
  const [state, setState] = useState<NutritionStateData>(() => loadLocalNutrition());
  const [customWeeklyMenu, setCustomWeeklyMenu] = useState<NutritionDayPlan[] | null>(() =>
    loadSavedCustomMenu()
  );
  const weeklyMenu = customWeeklyMenu ?? WEEKLY_MENU;
  const weeklyMenuRef = useRef(weeklyMenu);
  weeklyMenuRef.current = weeklyMenu;
  const stateRef = useRef<NutritionStateData>(state);
  stateRef.current = state;
  const dirtyLocalRef = useRef<boolean>(loadNutritionDirty());
  const lastSyncedSigRef = useRef<string | null>(null);
  const cloudDebounceRef = useRef<number | null>(null);

  const applyCustomWeeklyMenu = useCallback((nextMenu: NutritionDayPlan[]) => {
    setCustomWeeklyMenu(nextMenu);
    try {
      window.localStorage.setItem(CUSTOM_MENU_STORAGE_KEY, JSON.stringify(nextMenu));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const resetCustomWeeklyMenu = useCallback(() => {
    setCustomWeeklyMenu(null);
    try {
      window.localStorage.removeItem(CUSTOM_MENU_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }, []);

  // Local offline mirror
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota / private mode
    }
  }, [state]);

  const persistToCloud = useCallback(
    async (nextState: NutritionStateData): Promise<boolean> => {
      if (cloudDebounceRef.current !== null) {
        window.clearTimeout(cloudDebounceRef.current);
        cloudDebounceRef.current = null;
      }
      if (!user || isFirestoreQuotaPaused()) return false;
      const path = `users/${user.uid}/nutritionState/current`;
      try {
        const clean = sanitizeNutritionStateForFirestore(nextState, user.uid);
        const sig = JSON.stringify(clean);
        if (lastSyncedSigRef.current === sig) {
          dirtyLocalRef.current = false;
          saveNutritionDirty(false);
          return true;
        }
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, `users/${user.uid}/nutritionState`, 'current'), {
            ...clean,
            updatedAt: serverTimestamp(),
          })
        );
        lastSyncedSigRef.current = sig;
        dirtyLocalRef.current = false;
        saveNutritionDirty(false);
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, path);
        return false;
      }
    },
    [user]
  );

  const scheduleCloudPersist = useCallback(() => {
    if (cloudDebounceRef.current !== null) {
      window.clearTimeout(cloudDebounceRef.current);
    }
    cloudDebounceRef.current = window.setTimeout(() => {
      cloudDebounceRef.current = null;
      void persistToCloud(stateRef.current);
    }, 2500);
  }, [persistToCloud]);

  // Flush pending debounced nutrition writes on tab hide or unmount
  useEffect(() => {
    const flushIfDirty = () => {
      if (cloudDebounceRef.current !== null) {
        window.clearTimeout(cloudDebounceRef.current);
        cloudDebounceRef.current = null;
      }
      if (dirtyLocalRef.current && user && !isFirestoreQuotaPaused()) {
        void persistToCloud(stateRef.current);
      }
    };
    window.addEventListener('pagehide', flushIfDirty);
    return () => {
      window.removeEventListener('pagehide', flushIfDirty);
      flushIfDirty();
    };
  }, [user, persistToCloud]);

  // Real-time Firestore listener when signed in (read-only: never write inside onSnapshot)
  useEffect(() => {
    if (!authReady || !user) return;
    const path = `users/${user.uid}/nutritionState/current`;
    const ref = doc(db, `users/${user.uid}/nutritionState`, 'current');

    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (!snap.exists()) return;
        if (dirtyLocalRef.current && !snap.metadata.fromCache) return;
        const data = snap.data() as Partial<NutritionStateData>;
        const next: NutritionStateData = {
          completedMeals: data.completedMeals || {},
          mealVariants: data.mealVariants || {},
          mealEdits: sanitizeMealEditsMap(data.mealEdits),
          customFoods: sanitizeCustomFoodsList(data.customFoods),
          savedMeals: sanitizeSavedMealsList(data.savedMeals),
          extraMeals: data.extraMeals || {},
          supplements: data.supplements || {},
          inventoryChecked: data.inventoryChecked || {},
          customInventory: Array.isArray(data.customInventory) ? data.customInventory : [],
          scanHistory: Array.isArray(data.scanHistory) ? data.scanHistory : [],
        };
        lastSyncedSigRef.current = JSON.stringify(
          sanitizeNutritionStateForFirestore(next, user.uid)
        );
        stateRef.current = next;
        setState(next);
      },
      (error) => {
        reportFirestoreError(error, OperationType.GET, path);
      }
    );

    return () => unsub();
  }, [authReady, user]);

  const syncNutritionWithCloud = useCallback(async (): Promise<{
    ok: boolean;
    errorMessage?: string;
  }> => {
    if (!user) return { ok: false, errorMessage: 'Sin sesión de Google activa.' };
    if (isFirestoreQuotaPaused()) {
      return {
        ok: false,
        errorMessage:
          'Cuota diaria gratuita de Firebase Firestore alcanzada. Tu plan de nutrición sigue guardado en este dispositivo.',
      };
    }
    const path = `users/${user.uid}/nutritionState/current`;
    try {
      if (dirtyLocalRef.current) {
        const pushed = await persistToCloud(stateRef.current);
        return pushed ? { ok: true } : { ok: false, errorMessage: 'No se pudo guardar Nutrición en Firestore.' };
      }
      const snap = await getDoc(doc(db, `users/${user.uid}/nutritionState`, 'current'));
      if (snap.exists()) {
        const data = snap.data() as Partial<NutritionStateData>;
        const next: NutritionStateData = {
          completedMeals: data.completedMeals || {},
          mealVariants: data.mealVariants || {},
          mealEdits: sanitizeMealEditsMap(data.mealEdits),
          customFoods: sanitizeCustomFoodsList(data.customFoods),
          savedMeals: sanitizeSavedMealsList(data.savedMeals),
          extraMeals: data.extraMeals || {},
          supplements: data.supplements || {},
          inventoryChecked: data.inventoryChecked || {},
          customInventory: Array.isArray(data.customInventory) ? data.customInventory : [],
          scanHistory: Array.isArray(data.scanHistory) ? data.scanHistory : [],
        };
        lastSyncedSigRef.current = JSON.stringify(
          sanitizeNutritionStateForFirestore(next, user.uid)
        );
        stateRef.current = next;
        setState(next);
      }
      return { ok: true };
    } catch (error) {
      const alert = reportFirestoreError(error, OperationType.GET, path);
      return { ok: false, errorMessage: alert.message };
    }
  }, [user, persistToCloud]);

  const mutate = useCallback(
    (updater: (prev: NutritionStateData) => NutritionStateData) => {
      const next = updater(stateRef.current);
      stateRef.current = next;
      dirtyLocalRef.current = true;
      saveNutritionDirty(true);
      setState(next);
      scheduleCloudPersist();
    },
    [scheduleCloudPersist]
  );

  const updateMealOption = useCallback(
    (
      dayId: NutritionDayId,
      mealKey: MealKey,
      variantIdx: number,
      nextEdit: MealOptionEdit,
      dateIso?: string
    ) => {
      const editKey = dateIso
        ? getDateMealEditKey(dateIso, mealKey, variantIdx)
        : getMealEditKey(dayId, mealKey, variantIdx);
      const cleanEdit = sanitizeMealOptionEdit(
        dateIso ? { ...nextEdit, dateIso } : nextEdit
      );
      if (!cleanEdit) return;
      mutate((prev) => ({
        ...prev,
        mealEdits: sanitizeMealEditsMap({
          ...(prev.mealEdits || {}),
          [editKey]: cleanEdit,
        }),
      }));
    },
    [mutate]
  );

  const restoreMealOption = useCallback(
    (
      dayId: NutritionDayId,
      mealKey: MealKey,
      variantIdx: number,
      dateIso?: string
    ) => {
      const legacyKey = getMealEditKey(dayId, mealKey, variantIdx);
      const dateKey = dateIso ? getDateMealEditKey(dateIso, mealKey, variantIdx) : null;
      mutate((prev) => {
        const nextEdits = { ...(prev.mealEdits || {}) };
        if (dateKey) delete nextEdits[dateKey];
        delete nextEdits[legacyKey];
        return {
          ...prev,
          mealEdits: nextEdits,
        };
      });
      if (customWeeklyMenu) {
        const nextMenu = restoreMealOptionInMenu(
          weeklyMenuRef.current,
          WEEKLY_MENU,
          dayId,
          mealKey,
          variantIdx
        );
        applyCustomWeeklyMenu(nextMenu);
      }
    },
    [mutate, customWeeklyMenu, applyCustomWeeklyMenu]
  );

  const addCustomFood = useCallback(
    (food: Omit<CustomFoodItem, 'id'>): CustomFoodItem | null => {
      const clean = sanitizeCustomFood({
        ...food,
        id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      });
      if (!clean) return null;
      mutate((prev) => ({
        ...prev,
        customFoods: [clean, ...(prev.customFoods || [])].slice(0, 80),
      }));
      return clean;
    },
    [mutate]
  );

  const deleteCustomFood = useCallback(
    (foodId: string) => {
      mutate((prev) => ({
        ...prev,
        customFoods: (prev.customFoods || []).filter((f) => f.id !== foodId),
      }));
    },
    [mutate]
  );

  const saveMealTemplate = useCallback(
    (template: Omit<SavedMealTemplate, 'id' | 'createdAt'>): SavedMealTemplate | null => {
      const clean = sanitizeSavedMeal({
        ...template,
        id: `sm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString().slice(0, 10),
      });
      if (!clean) return null;
      mutate((prev) => ({
        ...prev,
        savedMeals: [clean, ...(prev.savedMeals || [])].slice(0, 40),
      }));
      return clean;
    },
    [mutate]
  );

  const deleteMealTemplate = useCallback(
    (templateId: string) => {
      mutate((prev) => ({
        ...prev,
        savedMeals: (prev.savedMeals || []).filter((m) => m.id !== templateId),
      }));
    },
    [mutate]
  );

  const toggleMeal = useCallback(
    (dayId: NutritionDayId, mealKey: MealKey) => {
      const key = `${dayId}_${mealKey}`;
      mutate((prev) => {
        const nextCompleted = { ...prev.completedMeals };
        if (nextCompleted[key]) delete nextCompleted[key];
        else nextCompleted[key] = true;
        return { ...prev, completedMeals: nextCompleted };
      });
    },
    [mutate]
  );

  const cycleMealVariant = useCallback(
    (dayId: NutritionDayId, mealKey: MealKey) => {
      const key = `${dayId}_${mealKey}`;
      const day = weeklyMenuRef.current.find((d) => d.id === dayId);
      const slot = day?.meals.find((m) => m.key === mealKey);
      const total = slot?.options.length || 3;
      mutate((prev) => ({
        ...prev,
        mealVariants: {
          ...prev.mealVariants,
          [key]: ((prev.mealVariants[key] || 0) + 1) % total,
        },
      }));
    },
    [mutate]
  );

  const addExtraMeal = useCallback(
    (dayId: NutritionDayId, entry: Omit<ExtraMealEntry, 'id' | 'time'>) => {
      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const item: ExtraMealEntry = {
        id: `ex_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        name: entry.name.trim().slice(0, 120) || 'Extra',
        kcal: Math.max(0, Math.min(5000, Math.round(entry.kcal))),
        prot: Math.max(0, Math.min(400, Math.round(entry.prot))),
        source: entry.source,
        time,
      };
      mutate((prev) => ({
        ...prev,
        extraMeals: {
          ...prev.extraMeals,
          [dayId]: [...(prev.extraMeals[dayId] || []), item].slice(0, 20),
        },
      }));
    },
    [mutate]
  );

  const removeExtraMeal = useCallback(
    (dayId: NutritionDayId, entryId: string) => {
      mutate((prev) => {
        const list = (prev.extraMeals[dayId] || []).filter((e) => e.id !== entryId);
        const nextExtras = { ...prev.extraMeals };
        if (list.length === 0) delete nextExtras[dayId];
        else nextExtras[dayId] = list;
        return { ...prev, extraMeals: nextExtras };
      });
    },
    [mutate]
  );

  const resetDay = useCallback(
    (dayId: NutritionDayId) => {
      mutate((prev) => {
        const nextCompleted = { ...prev.completedMeals };
        const nextSupps = { ...prev.supplements };
        const nextExtras = { ...prev.extraMeals };
        Object.keys(nextCompleted).forEach((k) => {
          if (k.startsWith(`${dayId}_`)) delete nextCompleted[k];
        });
        Object.keys(nextSupps).forEach((k) => {
          if (k.startsWith(`${dayId}_`)) delete nextSupps[k];
        });
        delete nextExtras[dayId];
        return {
          ...prev,
          completedMeals: nextCompleted,
          supplements: nextSupps,
          extraMeals: nextExtras,
        };
      });
    },
    [mutate]
  );

  const toggleSupplement = useCallback(
    (dayId: NutritionDayId, suppId: string) => {
      const key = `${dayId}_${suppId}`;
      mutate((prev) => {
        const next = { ...prev.supplements };
        if (next[key]) delete next[key];
        else next[key] = true;
        return { ...prev, supplements: next };
      });
    },
    [mutate]
  );

  const toggleInventoryItem = useCallback(
    (itemKey: string) => {
      mutate((prev) => {
        const next = { ...prev.inventoryChecked };
        if (next[itemKey]) delete next[itemKey];
        else next[itemKey] = true;
        return { ...prev, inventoryChecked: next };
      });
    },
    [mutate]
  );

  const addCustomInventoryItem = useCallback(
    (item: CustomInventoryItem) => {
      const cleanName = item.name.trim().slice(0, 120);
      if (!cleanName) return;
      const clean: CustomInventoryItem = {
        name: cleanName,
        qty: item.qty.trim().slice(0, 40) || '1 ud',
        cat: item.cat || 'cat_despensa',
      };
      mutate((prev) => ({
        ...prev,
        customInventory: [clean, ...prev.customInventory].slice(0, 80),
      }));
    },
    [mutate]
  );

  const removeCustomInventoryItem = useCallback(
    (index: number) => {
      mutate((prev) => ({
        ...prev,
        customInventory: prev.customInventory.filter((_, i) => i !== index),
      }));
    },
    [mutate]
  );

  const resetInventoryChecked = useCallback(() => {
    mutate((prev) => ({ ...prev, inventoryChecked: {} }));
  }, [mutate]);

  const addScanHistory = useCallback(
    (entry: Omit<ScanHistoryEntry, 'id'>) => {
      const item: ScanHistoryEntry = {
        ...entry,
        id: `sc_${Date.now()}`,
      };
      mutate((prev) => ({
        ...prev,
        scanHistory: [item, ...prev.scanHistory].slice(0, 30),
      }));
    },
    [mutate]
  );

  const clearScanHistory = useCallback(() => {
    mutate((prev) => ({ ...prev, scanHistory: [] }));
  }, [mutate]);

  return {
    state,
    weeklyMenu,
    hasCustomMenu: customWeeklyMenu !== null,
    applyCustomWeeklyMenu,
    resetCustomWeeklyMenu,
    updateMealOption,
    restoreMealOption,
    addCustomFood,
    deleteCustomFood,
    saveMealTemplate,
    deleteMealTemplate,
    toggleMeal,
    cycleMealVariant,
    addExtraMeal,
    removeExtraMeal,
    resetDay,
    toggleSupplement,
    toggleInventoryItem,
    addCustomInventoryItem,
    removeCustomInventoryItem,
    resetInventoryChecked,
    addScanHistory,
    clearScanHistory,
    syncNutritionWithCloud,
  };
}
