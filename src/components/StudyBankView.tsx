import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  FileUp,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { TEMARIO } from '../data/studyData';
import type { StudyQuestion } from '../types/study';

interface StudyBankViewProps {
  allQuestions: StudyQuestion[];
  customQuestionsCount: number;
  deletedBaseCount: number;
  onAddSingle: (input: {
    tema: number;
    enunciado: string;
    opciones: [string, string, string];
    correcta: 0 | 1 | 2;
    ref: string;
    exp: string;
    fuente?: string;
  }) => Promise<{ added: boolean; duplicate?: boolean }>;
  onImportUniversal: (
    rawText: string,
    sourceLabel?: string
  ) => Promise<{ added: number; duplicates: number; skipped: number; restoredBackup: boolean }>;
  onDeleteQuestion: (q: StudyQuestion) => Promise<void>;
  onRestoreBase: () => void;
  onExportBackup: () => void;
  onExportCustomBank: () => void;
  onToast: (msg: string) => void;
  driveSyncSlot?: React.ReactNode;
}

const PAGE_SIZE = 20;

export const StudyBankView: React.FC<StudyBankViewProps> = ({
  allQuestions,
  customQuestionsCount,
  deletedBaseCount,
  onAddSingle,
  onImportUniversal,
  onDeleteQuestion,
  onRestoreBase,
  onExportBackup,
  onExportCustomBank,
  onToast,
  driveSyncSlot,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [temaFilter, setTemaFilter] = useState<string>('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'base' | 'custom'>('all');
  const [page, setPage] = useState(0);

  // Importer panel
  const [pasteText, setPasteText] = useState('');
  const [importSource, setImportSource] = useState('Academia');
  const [importing, setImporting] = useState(false);

  // Manual question form
  const [showManual, setShowManual] = useState(false);
  const [mTema, setMTema] = useState(1);
  const [mEnunciado, setMEnunciado] = useState('');
  const [mA, setMA] = useState('');
  const [mB, setMB] = useState('');
  const [mC, setMC] = useState('');
  const [mCorrecta, setMCorrecta] = useState<0 | 1 | 2>(0);
  const [mRef, setMRef] = useState('');
  const [mExp, setMExp] = useState('');

  const filtered = useMemo(() => {
    const qLower = search.trim().toLowerCase();
    return allQuestions.filter((q) => {
      if (originFilter === 'base' && !q.isBase) return false;
      if (originFilter === 'custom' && q.isBase) return false;
      if (temaFilter !== 'all' && q.tema !== Number(temaFilter)) return false;
      if (qLower) {
        const hay = `${q.enunciado} ${q.ref} ${q.fuente} ${q.opciones.join(' ')}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [allQuestions, search, temaFilter, originFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleRunImport = async (raw: string, source: string) => {
    if (!raw.trim()) return;
    setImporting(true);
    try {
      const res = await onImportUniversal(raw, source);
      if (res.restoredBackup) {
        onToast(
          `Respaldo Edupol restaurado (+${res.added} preguntas nuevas, ${res.duplicates} duplicadas)`
        );
      } else if (res.added > 0) {
        onToast(
          `Importadas ${res.added} preguntas (${res.duplicates} duplicadas, ${res.skipped} omitidas)`
        );
      } else {
        onToast(`No se añadieron preguntas nuevas (${res.duplicates} duplicadas, ${res.skipped} no válidas)`);
      }
      setPasteText('');
    } finally {
      setImporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const label = file.name.replace(/\.(json|csv|txt)$/i, '').slice(0, 60) || importSource;
    await handleRunImport(text, label);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mEnunciado.trim().length < 5 || !mA.trim() || !mB.trim() || !mC.trim()) {
      onToast('Rellena el enunciado y las 3 opciones A, B y C');
      return;
    }
    const res = await onAddSingle({
      tema: mTema,
      enunciado: mEnunciado,
      opciones: [mA, mB, mC],
      correcta: mCorrecta,
      ref: mRef,
      exp: mExp,
      fuente: 'Manual',
    });
    if (res.duplicate) {
      onToast('Esa pregunta ya existe en tu banco');
      return;
    }
    setMEnunciado('');
    setMA('');
    setMB('');
    setMC('');
    setMRef('');
    setMExp('');
    setShowManual(false);
    onToast('Pregunta guardada y sincronizada');
  };

  const handleDownloadTemplate = () => {
    const sample = [
      {
        tema: 1,
        enunciado: 'Según el art. 1.1 del Código Civil, las fuentes del ordenamiento jurídico español son:',
        opciones: [
          'La ley, la costumbre y los principios generales del derecho',
          'La Constitución, la jurisprudencia y los reglamentos',
          'La ley, los decretos y los tratados únicamente',
        ],
        correcta: 0,
        ref: 'Art. 1.1 Código Civil',
        exp: 'Las fuentes son la ley, la costumbre y los principios generales del derecho.',
      },
    ];
    const blob = new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla_edupol_preguntas.json';
    a.click();
    URL.revokeObjectURL(url);
    onToast('Plantilla JSON descargada');
  };

  return (
    <div className="space-y-5">
      {driveSyncSlot}
      {/* Universal Importer & Backup Controls */}
      <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-white">
              Importador Universal & Respaldo Edupol
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Importa preguntas en JSON, CSV (con punto y coma) o tu copia completa de Edupol anterior (`cnp_full_backup`).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" /> Plantilla JSON
            </button>
            <button
              type="button"
              onClick={onExportCustomBank}
              className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" /> Exportar banco ({customQuestionsCount})
            </button>
            <button
              type="button"
              onClick={onExportBackup}
              className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" /> Copia completa
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.csv,.txt"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-8 space-y-2">
            <label htmlFor="study-import-text" className="sr-only">
              Pegar JSON o CSV de preguntas
            </label>
            <textarea
              id="study-import-text"
              rows={3}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Pega aquí tu JSON, backup Edupol o líneas CSV (tema;enunciado;A;B;C;correcta;ref;exp)..."
              className="w-full rounded-xl bg-[#090e17] border border-[#223047] p-3 text-xs font-mono text-white outline-none focus:border-sky-400"
            />
          </div>
          <div className="lg:col-span-4 flex flex-col justify-between gap-2">
            <div>
              <label htmlFor="import-source" className="block text-[11px] font-semibold text-slate-400 mb-1">
                Etiqueta de origen
              </label>
              <input
                id="import-source"
                type="text"
                value={importSource}
                onChange={(e) => setImportSource(e.target.value)}
                className="w-full min-h-[38px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-sky-400"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={importing || !pasteText.trim()}
                onClick={() => void handleRunImport(pasteText, importSource)}
                className="min-h-[40px] rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Importar texto
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] rounded-xl bg-[#172234] border border-[#223047] text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5 text-sky-400" /> Subir archivo
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#223047]">
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> {showManual ? 'Ocultar formulario manual' : 'Añadir pregunta manual'}
          </button>
          {deletedBaseCount > 0 && (
            <button
              type="button"
              onClick={() => {
                onRestoreBase();
                onToast('Preguntas base restauradas');
              }}
              className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Restaurar {deletedBaseCount} preguntas base ocultas
            </button>
          )}
        </div>

        {showManual && (
          <form onSubmit={(e) => void handleManualSubmit(e)} className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="m-tema" className="block text-xs font-semibold text-slate-400 mb-1">
                  Tema BOE (1-45)
                </label>
                <select
                  id="m-tema"
                  value={mTema}
                  onChange={(e) => setMTema(Number(e.target.value))}
                  className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
                >
                  {TEMARIO.map((t) => (
                    <option key={t.num} value={t.num}>
                      T{t.num} · {t.titulo}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="m-corr" className="block text-xs font-semibold text-slate-400 mb-1">
                  Respuesta correcta
                </label>
                <select
                  id="m-corr"
                  value={mCorrecta}
                  onChange={(e) => setMCorrecta(Number(e.target.value) as 0 | 1 | 2)}
                  className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
                >
                  <option value={0}>Opción A</option>
                  <option value={1}>Opción B</option>
                  <option value={2}>Opción C</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="m-enun" className="block text-xs font-semibold text-slate-400 mb-1">
                Enunciado
              </label>
              <textarea
                id="m-enun"
                rows={2}
                value={mEnunciado}
                onChange={(e) => setMEnunciado(e.target.value)}
                placeholder="Escribe el enunciado exacto de la pregunta..."
                className="w-full rounded-lg bg-[#111927] border border-[#223047] p-2.5 text-xs text-white outline-none focus:border-sky-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={mA}
                onChange={(e) => setMA(e.target.value)}
                placeholder="Opción A"
                aria-label="Opción A"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
              <input
                type="text"
                value={mB}
                onChange={(e) => setMB(e.target.value)}
                placeholder="Opción B"
                aria-label="Opción B"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
              <input
                type="text"
                value={mC}
                onChange={(e) => setMC(e.target.value)}
                placeholder="Opción C"
                aria-label="Opción C"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={mRef}
                onChange={(e) => setMRef(e.target.value)}
                placeholder="Referencia legal (opcional, ej. Art. 17 CE)"
                aria-label="Referencia legal"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
              <input
                type="text"
                value={mExp}
                onChange={(e) => setMExp(e.target.value)}
                placeholder="Explicación breve (opcional)"
                aria-label="Explicación"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
            </div>

            <button
              type="submit"
              className="min-h-[40px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer"
            >
              Guardar pregunta en el banco
            </button>
          </form>
        )}
      </section>

      {/* Bank Search & List */}
      <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="font-display text-xl font-bold text-white">
            Banco activo ({filtered.length} preguntas)
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Buscar enunciado o ley..."
                aria-label="Buscar en el banco de preguntas"
                className="min-h-[38px] pl-8 pr-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs text-white outline-none focus:border-sky-400"
              />
            </div>

            <select
              value={temaFilter}
              onChange={(e) => {
                setTemaFilter(e.target.value);
                setPage(0);
              }}
              aria-label="Filtrar por tema"
              className="min-h-[38px] px-2.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs text-white"
            >
              <option value="all">Todos los temas</option>
              {TEMARIO.map((t) => (
                <option key={t.num} value={String(t.num)}>
                  Tema {t.num}
                </option>
              ))}
            </select>

            <select
              value={originFilter}
              onChange={(e) => {
                setOriginFilter(e.target.value as 'all' | 'base' | 'custom');
                setPage(0);
              }}
              aria-label="Filtrar por origen"
              className="min-h-[38px] px-2.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs text-white"
            >
              <option value="all">Todo ({allQuestions.length})</option>
              <option value="base">Base Edupol</option>
              <option value="custom">Importadas ({customQuestionsCount})</option>
            </select>
          </div>
        </div>

        <div className="divide-y divide-[#223047]">
          {pageItems.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No hay preguntas que coincidan con ese filtro.
            </p>
          ) : (
            pageItems.map((q) => (
              <article key={q.id} className="py-3.5 flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-bold text-sky-400">
                      T{q.tema} · Bloque {q.bloque}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-400">{q.fuente}</span>
                    {q.ref && (
                      <>
                        <span className="text-slate-500">·</span>
                        <span className="text-amber-300">{q.ref}</span>
                      </>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm font-semibold text-white leading-snug">
                    {q.enunciado}
                  </p>
                  <p className="text-[11px] text-emerald-400">
                    Correcta ({['A', 'B', 'C'][q.correcta]}): {q.opciones[q.correcta]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void onDeleteQuestion(q);
                    onToast(q.isBase ? 'Pregunta base ocultada' : 'Pregunta eliminada');
                  }}
                  aria-label={`Eliminar pregunta de tema ${q.tema}`}
                  className="p-2 rounded-lg bg-[#090e17] border border-[#223047] text-slate-500 hover:text-rose-400 shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </article>
            ))
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-[#223047] text-xs">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Anterior
            </button>
            <span className="font-mono-num text-slate-400">
              Página {safePage + 1} de {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Siguiente
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
