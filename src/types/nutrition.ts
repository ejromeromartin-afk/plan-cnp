export type NutritionDayId = 'lun' | 'mar' | 'mie' | 'jue' | 'vie' | 'sab' | 'dom';

export type MealKey = 'desayuno' | 'comida' | 'merienda' | 'cena';

export interface MealOption {
  name: string;
  kcal: number;
  prot: number;
  items: string;
  prep: string;
}

export interface MealSlot {
  key: MealKey;
  title: string;
  icon: string;
  options: MealOption[];
}

export interface NutritionDayPlan {
  id: NutritionDayId;
  letter: string;
  short: string;
  label: string;
  workout: string;
  workoutIcon: string;
  tagClass: 'tag-run' | 'tag-gym' | 'tag-pool' | 'tag-swim' | 'tag-rest';
  alert: string;
  meals: MealSlot[];
}

export interface SupplementItem {
  id: string;
  label: string;
  time: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  qty: string;
}

export interface InventoryCategory {
  id: string;
  category: string;
  badge: string;
  items: InventoryItem[];
}

export interface CustomInventoryItem {
  name: string;
  qty: string;
  cat: string;
}

export interface ImproviseIngredient {
  id: string;
  label: string;
  unit: string;
  step: number;
  defaultQty: number;
  kcalPerUnit: number;
  protPerUnit: number;
}

export interface ImproviseRow {
  rowId: string;
  ingredientId: string;
  qty: number;
}

export interface ExtraMealEntry {
  id: string;
  name: string;
  kcal: number;
  prot: number;
  source: 'Improvisado' | 'Escáner IA' | 'Manual';
  time: string;
}

export interface PlateIngredientBreakdown {
  nombre: string;
  peso_g: number;
  kcal: number;
  prot_g: number;
}

export interface PlateScanResult {
  nombre_plato: string;
  calorias: number;
  proteina_g: number;
  hidratos_g: number;
  grasas_g: number;
  ingredientes: PlateIngredientBreakdown[];
  consejo_deficit: string;
}

export interface ScanHistoryEntry {
  id: string;
  name: string;
  kcal: number;
  prot: number;
  carbs: number;
  fat: number;
  date: string;
  time: string;
  dayId: NutritionDayId;
}

export interface AddedMealIngredient {
  text: string;
  kcal: number;
  prot: number;
}

export interface MealOptionEdit {
  name: string;
  customName?: boolean;
  kcal: number;
  prot: number;
  items: string;
  prep: string;
  customPrep?: boolean;
  removedItems: string[];
  addedItems: AddedMealIngredient[];
}

export interface NutritionStateData {
  completedMeals: Record<string, boolean>;
  mealVariants: Record<string, number>;
  mealEdits?: Record<string, MealOptionEdit>;
  extraMeals: Record<string, ExtraMealEntry[]>;
  supplements: Record<string, boolean>;
  inventoryChecked: Record<string, boolean>;
  customInventory: CustomInventoryItem[];
  scanHistory: ScanHistoryEntry[];
}
