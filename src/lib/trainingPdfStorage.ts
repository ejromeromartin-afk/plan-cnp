import { clearTabPdf, loadTabPdf, saveTabPdf, type StoredTabPdf } from './tabPdfStorage';

export type StoredTrainingPdf = StoredTabPdf;

export async function saveTrainingPdf(file: File): Promise<StoredTrainingPdf> {
  return saveTabPdf('entreno', file);
}

export async function loadTrainingPdf(): Promise<StoredTrainingPdf | null> {
  return loadTabPdf('entreno');
}

export async function clearTrainingPdf(): Promise<void> {
  await clearTabPdf('entreno');
}
