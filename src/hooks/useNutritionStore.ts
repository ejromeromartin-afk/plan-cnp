import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { WEEKLY_MENU } from '../data/nutritionData';
import type {
  CustomInventoryItem,
  ExtraMealEntry,
  MealKey,
  NutritionDayId,
  NutritionStateData,
  ScanHistoryEntry,
} from '../types/nutrition';
import { sanitizeNutritionStateForFirestore } from '../utils/nutritionMath';

const LOCAL_STORAGE_KEY = 'plan_cnp_nutrition_v1';

const DEFAULT_NUTRITION_STATE: NutritionStateData = {
  completedMeals: {},
  mealVariants: {},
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
  const stateRef = useRef<NutritionStateData>(state);
  stateRef.current = state;

  // Local offline mirror
  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota / private mode
    }
  }, [state]);

  const persistToCloud = useCallback(
    async (nextState: NutritionStateData) => {
      if (!user) return;
      const path = `users/${user.uid}/nutritionState/current`;
      try {
        const clean = sanitizeNutritionStateForFirestore(nextState, user.uid);
        await setDoc(doc(db, `users/${user.uid}/nutritionState`, 'current'), {
          ...clean,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [user]
  );

  // Real-time Firestore listener when signed in
  useEffect(() => {
    if (!authReady || !user) return;
    const path = `users/${user.uid}/nutritionState/current`;
    const ref = doc(db, `users/${user.uid}/nutritionState`, 'current');

    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<NutritionStateData>;
          setState({
            completedMeals: data.completedMeals || {},
            mealVariants: data.mealVariants || {},
            extraMeals: data.extraMeals || {},
            supplements: data.supplements || {},
            inventoryChecked: data.inventoryChecked || {},
            customInventory: Array.isArray(data.customInventory) ? data.customInventory : [],
            scanHistory: Array.isArray(data.scanHistory) ? data.scanHistory : [],
          });
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, path);
      }
    );

    return () => unsub();
  }, [authReady, user]);

  const mutate = useCallback(
    (updater: (prev: NutritionStateData) => NutritionStateData) => {
      const next = updater(stateRef.current);
      stateRef.current = next;
      setState(next);
      void persistToCloud(next);
    },
    [persistToCloud]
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
      const day = WEEKLY_MENU.find((d) => d.id === dayId);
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
  };
}
