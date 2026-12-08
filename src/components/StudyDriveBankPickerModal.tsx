import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Cloud,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  RefreshCw,
  Search,
  Share2,
  X,
} from 'lucide-react';
import { TEMARIO } from '../data/studyData';
import { invalidateDriveAccessToken } from '../lib/firebase';
import {
  listDriveFolderContents,
  searchDrivePdfsByQuery,
  type DriveBrowserItem,
} from '../lib/googleDrive';
import type { BankPdfImportMode } from '../utils/bankPdfImport';
import {
  filterDriveBrowserItems,
  formatDriveFileSize,
  formatDriveModifiedShort,
} from '../utils/driveBankPicker';

type DriveBrowseTab = 'recent' | 'my_drive' | 'shared';

interface BreadcrumbNode {
  id: string;
  name: string;
}

interface StudyDriveBankPickerModalProps {
  driveAccessToken: string | null;
  authLoading: boolean;
  initialTema: number | null;
  initialMode: BankPdfImportMode;
  importing: boolean;
  onConnectDrive: (forceConsent?: boolean) => Promise<string | null>;
  onImportSelected: (
    files: DriveBrowserItem[],
    temaOverride: number | null,
    mode: BankPdfImportMode
  ) => Promise<void>;
  onClose: () => void;
}

export const StudyDriveBankPickerModal: React.FC<StudyDriveBankPickerModalProps> = ({
  driveAccessToken,
  authLoading,
  initialTema,
  initialMode,
  importing,
  onConnectDrive,
  onImportSelected,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<DriveBrowseTab>('recent');
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbNode[]>([]);
  const [items, setItems] = useState<DriveBrowserItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [remoteSearchActive, setRemoteSearchActive] = useState(false);
  const [selectedMap, setSelectedMap] = useState<Record<string, DriveBrowserItem>>({});
  const [selectedTema, setSelectedTema] = useState<string>(
    initialTema !== null ? String(initialTema) : 'auto'
  );
  const [importMode, setImportMode] = useState<BankPdfImportMode>(initialMode);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !importing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [importing, onClose]);

  const loadView = useCallback(
    async (
      tab: DriveBrowseTab,
      folderStack: BreadcrumbNode[],
      tokenOverride?: string | null,
      remoteQuery?: string
    ) => {
      const token = tokenOverride ?? driveAccessToken;
      if (!token) {
        setItems([]);
        return;
      }
      setLoading(true);
      setErrorMsg(null);
      setNeedsReconnect(false);
      try {
        if (typeof remoteQuery === 'string') {
          const res = await searchDrivePdfsByQuery(remoteQuery, token);
          setItems(res);
          setRemoteSearchActive(Boolean(remoteQuery.trim()));
          return;
        }
        setRemoteSearchActive(false);
        if (tab === 'recent') {
          const res = await searchDrivePdfsByQuery('', token);
          setItems(res);
        } else if (folderStack.length > 0) {
          const current = folderStack[folderStack.length - 1];
          const res = await listDriveFolderContents(current.id, token);
          setItems(res);
        } else if (tab === 'my_drive') {
          const res = await listDriveFolderContents('root', token);
          setItems(res);
        } else {
          const res = await listDriveFolderContents('shared', token);
          setItems(res);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudieron cargar tus archivos de Drive.';
        if (msg === 'AUTH_EXPIRED') {
          invalidateDriveAccessToken();
          setNeedsReconnect(true);
          setErrorMsg('El permiso temporal de Google Drive caducó. Pulsa «Conectar con Google Drive» para renovarlo.');
        } else if (msg.startsWith('DRIVE_API_DISABLED|')) {
          setErrorMsg('Google Drive API no está activada todavía en este proyecto de Google Cloud.');
        } else {
          setErrorMsg(msg);
        }
      } finally {
        setLoading(false);
      }
    },
    [driveAccessToken]
  );

  useEffect(() => {
    if (!driveAccessToken) return;
    void loadView(activeTab, breadcrumbs, driveAccessToken);
  }, [driveAccessToken, activeTab, breadcrumbs, loadView]);

  const handleSwitchTab = (tab: DriveBrowseTab) => {
    setActiveTab(tab);
    setBreadcrumbs([]);
    setSearchInput('');
    setRemoteSearchActive(false);
  };

  const handleOpenFolder = (folder: DriveBrowserItem) => {
    const nextStack = [...breadcrumbs, { id: folder.targetId, name: folder.name }];
    setSearchInput('');
    setRemoteSearchActive(false);
    setBreadcrumbs(nextStack);
  };

  const handleGoUpFolder = () => {
    if (breadcrumbs.length === 0) return;
    setSearchInput('');
    setRemoteSearchActive(false);
    setBreadcrumbs((prev) => prev.slice(0, -1));
  };

  const handleJumpBreadcrumb = (idx: number) => {
    setSearchInput('');
    setRemoteSearchActive(false);
    if (idx < 0) {
      setBreadcrumbs([]);
    } else {
      setBreadcrumbs((prev) => prev.slice(0, idx + 1));
    }
  };

  const handleRemoteSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!driveAccessToken) return;
    const trimmed = searchInput.trim();
    if (!trimmed) {
      void loadView(activeTab, breadcrumbs, driveAccessToken);
      return;
    }
    void loadView(activeTab, breadcrumbs, driveAccessToken, trimmed);
  };

  const handleConnectClick = async () => {
    setErrorMsg(null);
    const token = await onConnectDrive(needsReconnect);
    if (token) {
      setNeedsReconnect(false);
      await loadView(activeTab, breadcrumbs, token);
    }
  };

  const toggleSelectPdf = (item: DriveBrowserItem) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[item.targetId]) {
        delete next[item.targetId];
      } else {
        next[item.targetId] = item;
      }
      return next;
    });
  };

  const selectedList = useMemo(() => Object.values(selectedMap), [selectedMap]);

  const visibleItems = useMemo(() => {
    if (remoteSearchActive) return items;
    return filterDriveBrowserItems(items, searchInput);
  }, [items, remoteSearchActive, searchInput]);

  const handleConfirmImport = async () => {
    if (selectedList.length === 0 || importing) return;
    const temaOverride = selectedTema === 'auto' ? null : Number(selectedTema);
    await onImportSelected(selectedList, temaOverride, importMode);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Seleccionar PDF desde Google Drive para el banco de preguntas"
      data-testid="drive-bank-picker-modal"
      style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4 overflow-hidden"
    >
      <div className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-[#0d1422] border border-sky-400/35 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 bg-[#111927] border-b border-[#223047] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1 flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-400/15 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0">
              <Cloud className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                Subir PDF desde Google Drive
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Selecciona uno o varios PDFs de tests o apuntes para guardar sus preguntas en el banco
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            aria-label="Cerrar selector de Google Drive"
            data-testid="drive-bank-picker-close"
            className="shrink-0 min-h-[40px] min-w-[40px] rounded-xl bg-[#090e17] border border-[#223047] hover:border-slate-400 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {!driveAccessToken || needsReconnect ? (
          <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center justify-center text-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-sky-500/15 border border-sky-400/35 text-sky-300 flex items-center justify-center">
              <Cloud className="w-7 h-7" />
            </div>
            <div className="space-y-1.5 max-w-md">
              <h3 className="font-display text-lg font-bold text-white">
                {needsReconnect ? 'Renueva el acceso a Google Drive' : 'Conecta tu Google Drive'}
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Podrás explorar tus carpetas y PDFs recientes en Google Drive (solo lectura) para extraer y guardar automáticamente las preguntas en tu banco sincronizado.
              </p>
            </div>

            {errorMsg && (
              <div className="w-full max-w-md rounded-xl bg-amber-500/10 border border-amber-400/35 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2 text-left">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              disabled={authLoading}
              onClick={() => void handleConnectClick()}
              data-testid="drive-bank-connect-btn"
              className="min-h-[44px] px-5 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-55 text-slate-900 font-semibold text-sm inline-flex items-center justify-center gap-2.5 shadow-md transition-colors cursor-pointer"
            >
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              <span>{authLoading ? 'Conectando...' : 'Conectar con Google Drive'}</span>
            </button>
          </div>
        ) : (
          <>
            {/* Tabs + Search */}
            <div className="px-4 py-3 bg-[#0a101c] border-b border-[#223047] space-y-2.5 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center rounded-xl bg-[#111927] border border-[#223047] p-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => handleSwitchTab('recent')}
                    data-testid="drive-tab-recent"
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      activeTab === 'recent'
                        ? 'bg-sky-400 text-slate-950 font-bold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    PDFs recientes
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchTab('my_drive')}
                    data-testid="drive-tab-mydrive"
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      activeTab === 'my_drive'
                        ? 'bg-sky-400 text-slate-950 font-bold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Mi unidad
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchTab('shared')}
                    data-testid="drive-tab-shared"
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      activeTab === 'shared'
                        ? 'bg-sky-400 text-slate-950 font-bold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Compartidos
                  </button>
                </div>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadView(activeTab, breadcrumbs)}
                  aria-label="Actualizar lista de Google Drive"
                  className="min-h-[32px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loading ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">Actualizar</span>
                </button>
              </div>

              <form onSubmit={handleRemoteSearchSubmit} className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => {
                      setSearchInput(e.target.value);
                      if (!e.target.value.trim() && remoteSearchActive) {
                        void loadView(activeTab, breadcrumbs);
                      }
                    }}
                    placeholder="Buscar PDF por nombre (ej. Simulacro, Tema 14, Test)..."
                    aria-label="Buscar PDF en Google Drive"
                    data-testid="drive-bank-search-input"
                    className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#111927] border border-[#223047] focus:border-sky-400 text-xs text-white placeholder:text-slate-500 outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="shrink-0 min-h-[38px] px-3 rounded-xl bg-[#111927] border border-sky-400/40 hover:border-sky-400 text-sky-300 hover:text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Buscar en Drive
                </button>
              </form>

              {/* Folder Breadcrumbs */}
              {activeTab !== 'recent' && !remoteSearchActive && (
                <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-400">
                  {breadcrumbs.length > 0 && (
                    <button
                      type="button"
                      onClick={handleGoUpFolder}
                      className="px-2 py-1 rounded-md bg-[#111927] border border-[#223047] hover:border-sky-400/60 text-slate-200 inline-flex items-center gap-1 mr-1 cursor-pointer"
                    >
                      <ArrowLeft className="w-3 h-3" />
                      Subir
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleJumpBreadcrumb(-1)}
                    className={`hover:text-white cursor-pointer ${
                      breadcrumbs.length === 0 ? 'text-sky-300 font-semibold' : ''
                    }`}
                  >
                    {activeTab === 'my_drive' ? 'Mi unidad' : 'Compartido conmigo'}
                  </button>
                  {breadcrumbs.map((node, idx) => (
                    <React.Fragment key={node.id}>
                      <span>/</span>
                      <button
                        type="button"
                        onClick={() => handleJumpBreadcrumb(idx)}
                        className={`hover:text-white truncate max-w-[160px] cursor-pointer ${
                          idx === breadcrumbs.length - 1 ? 'text-sky-300 font-semibold' : ''
                        }`}
                      >
                        {node.name}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>

            {/* File List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5 min-h-[240px]">
              {errorMsg && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-400/35 px-3.5 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-2">
                  <span>{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => void handleConnectClick()}
                    className="shrink-0 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-semibold cursor-pointer"
                  >
                    Reconectar
                  </button>
                </div>
              )}

              {loading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                  <span>Cargando archivos de Google Drive...</span>
                </div>
              ) : visibleItems.length === 0 ? (
                <div className="py-12 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-slate-300">
                    No se encontraron PDFs en esta vista
                  </p>
                  <p className="text-xs text-slate-500">
                    Prueba con «PDFs recientes», navega a otra carpeta o usa «Buscar en Drive».
                  </p>
                </div>
              ) : (
                visibleItems.map((item) => {
                  if (item.kind === 'folder') {
                    return (
                      <button
                        key={`folder-${item.targetId}`}
                        type="button"
                        onClick={() => handleOpenFolder(item)}
                        data-testid={`drive-folder-${item.targetId}`}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#111927] border border-[#223047] hover:border-sky-400/50 text-left flex items-center gap-3 transition-colors cursor-pointer"
                      >
                        <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="min-w-0 flex-1 text-xs font-semibold text-white truncate">
                          {item.name}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                          Abrir →
                        </span>
                      </button>
                    );
                  }

                  const isSelected = Boolean(selectedMap[item.targetId]);
                  const sizeLabel = formatDriveFileSize(item.size);
                  const dateLabel = formatDriveModifiedShort(item.modifiedTime);

                  return (
                    <button
                      key={`pdf-${item.targetId}`}
                      type="button"
                      onClick={() => toggleSelectPdf(item)}
                      aria-pressed={isSelected}
                      data-testid={`drive-pdf-item-${item.targetId}`}
                      className={`w-full px-3 py-2.5 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-sky-500/15 border-sky-400 text-white'
                          : 'bg-[#111927] border-[#223047] hover:border-sky-400/45 text-slate-200'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-sky-400 border-sky-400 text-slate-950'
                            : 'bg-[#090e17] border-[#334461] text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                      <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-white truncate">
                          {item.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400 mt-0.5">
                          {item.matchedTema !== null && item.matchedTema !== undefined && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/30 text-sky-300 font-mono-num font-bold">
                              T{item.matchedTema}
                            </span>
                          )}
                          {sizeLabel && <span className="font-mono-num">{sizeLabel}</span>}
                          {dateLabel && <span>{dateLabel}</span>}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer with Tema/Mode options + Import CTA */}
            <div className="px-4 py-3 bg-[#111927] border-t border-[#223047] space-y-2.5 shrink-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label="Tema destino para PDF de Drive"
                  value={selectedTema}
                  onChange={(e) => setSelectedTema(e.target.value)}
                  disabled={importing}
                  className="min-h-[36px] rounded-xl bg-[#090e17] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                >
                  <option value="auto">Tema: Auto detectar del PDF</option>
                  {TEMARIO.map((t) => (
                    <option key={t.num} value={String(t.num)}>
                      T{t.num} · {t.titulo.slice(0, 28)}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Modo de extracción para PDF de Drive"
                  value={importMode}
                  onChange={(e) => setImportMode(e.target.value as BankPdfImportMode)}
                  disabled={importing}
                  className="min-h-[36px] rounded-xl bg-[#090e17] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
                >
                  <option value="extract">Extraer preguntas de Test (→ Revisión)</option>
                  <option value="generate">Crear preguntas desde apuntes (IA → Revisión)</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-300">
                  {selectedList.length > 0 ? (
                    <>
                      <strong className="text-sky-300 font-mono-num">{selectedList.length}</strong>{' '}
                      {selectedList.length === 1 ? 'PDF seleccionado' : 'PDFs seleccionados'}
                    </>
                  ) : (
                    <span className="text-slate-400">Marca uno o varios PDFs de la lista</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={onClose}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer disabled:opacity-40"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={selectedList.length === 0 || importing}
                    onClick={() => void handleConfirmImport()}
                    data-testid="drive-bank-import-confirm-btn"
                    className="min-h-[40px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-45 text-slate-950 font-bold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    {importing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Importando de Drive...</span>
                      </>
                    ) : (
                      <>
                        <Cloud className="w-4 h-4" />
                        <span>
                          Importar y guardar preguntas
                          {selectedList.length > 0 ? ` (${selectedList.length})` : ''}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
